import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import axios from '../apiClient.js';
import { ItemDesignsButton } from '../Components/itemDesigns/ItemDesignsDialog';
import ItemPricesButton from '../Components/itemPrices/ItemPricesButton';

export default function EditItem({ itemId, closeModal }) {
    const [groupOptions, setGroupOptions] = useState([]);
    const [values, setValues] = useState({
       Item_name: '',
       Item_group: '',
    });
    const [item, setItem] = useState(null);

    useEffect(() => {
        axios.get("/api/itemgroup/GetItemgroupList")
            .then(res => {
                if (res.data.success) {
                    const options = res.data.result.map(item => item.Item_group);
                    setGroupOptions(options);
                }
            })
            .catch(err => {
                console.error("Error fetching item group options:", err);
            });
    }, []);

    useEffect(() => {
        if (itemId) {
            axios.get(`/api/items/${itemId}`)
                .then(res => {
                    if (res.data.success) {
                        const item = res.data.result;
                        setItem(item);
                        setValues({
                            Item_name: item.Item_name || '',
                            Item_group: item.Item_group || '',
                        });
                    }
                })
                .catch(err => console.error('Error fetching item data:', err));
        }
    }, [itemId]);

    const handleSaveChanges = (e) => {
        e.preventDefault();

        if (!values.Item_name || !values.Item_group) {
            toast.error('All fields are required.');
            return;
        }

        axios.put(`/api/items/update/${itemId}`, {
            Item_name: values.Item_name,
            Item_group: values.Item_group,
        })
        .then(res => {
            if (res.data.success) {
                toast.success('Item updated successfully!');
                closeModal();
            }
        })
        .catch(err => {
            console.error('Error updating item:', err);
            toast.error('Failed to update item.');
        });
    };

    return (
        <div className="bg-white-100">
            <h2 className="text-xl font-bold mb-4">Edit Item</h2>
            <form onSubmit={handleSaveChanges}>
            <div className="self-start bg-white p-2 w-100 mb-2 rounded-lg">
                <label>Item Name</label>
                <br></br>
                <input
                       type="text"
                        value={values.Item_name}
                      onChange={(e) => setValues({ ...values, Item_name: e.target.value })}
                      required
                />

                 <br></br>
                <label>Item Group</label>
                <br></br>
                <select
                    value={values.Item_group}
                    onChange={(e) => setValues({ ...values, Item_group: e.target.value })}
                    required
                >
                    {groupOptions.map((group, index) => (
                        <option key={index} value={group}>
                            {group}
                        </option>
                    ))}
                </select>
                <br></br>
                {item?.Item_uuid && (item.itemType || 'finished_item') === 'finished_item' && <ItemDesignsButton itemUuid={item.Item_uuid} itemName={item.Item_name} />}
                <ItemPricesButton itemId={itemId} />
                <button type="submit" className="btn btn-primary">Save Changes</button>
                    <br></br>
                    <button type="button" className="btn btn-secondary" onClick={closeModal}>Cancel</button>
                </div>
            </form>
        </div>
    );
}
